import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card, Badge } from '@/components/ui/data-display'
import { ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Form, FormField, Select, Textarea } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { useMockTeacherStore } from '@/stores/mockTeacherStore'
import type { Difficulty, MockQuestion, MockQuestionBank, QuestionType } from '@/mocks/teacher-workflow.fixtures'
import { toast } from '@/lib/toast'
import { QuestionOptionsFieldset } from './QuestionOptionsFieldset'
import { QuestionTopicFieldset } from './QuestionTopicFieldset'
import {
  DIFFICULTY_OPTIONS,
  QUESTION_TYPE_OPTIONS,
  changeQuestionTypeState,
  createOptionDrafts,
  getAvailableTopics,
  parseTopicList,
  toggleOptionCorrectState,
  validateAndBuildQuestionPayload,
  type QuestionFormErrors,
} from './question-editor.utils'

function TeacherQuestionEditForm({
  bank,
  question,
}: Readonly<{ bank: MockQuestionBank; question: MockQuestion }>) {
  const navigate = useNavigate()
  const allQuestions = useMockTeacherStore((s) => s.questions)
  const updateQuestion = useMockTeacherStore((s) => s.updateQuestion)

  const [type, setType] = useState<QuestionType>(question.type)
  const [autoPromotedMulti, setAutoPromotedMulti] = useState(false)
  const [content, setContent] = useState(question.content)
  const [difficulty, setDifficulty] = useState<Difficulty>(question.difficulty)
  const [topics, setTopics] = useState<string[]>(() => parseTopicList(question.topic))
  const [options, setOptions] = useState(() => createOptionDrafts(question.options, question.type))
  const [errors, setErrors] = useState<QuestionFormErrors>({})

  const availableTopics = getAvailableTopics(allQuestions, topics)

  function handleSubmit(event: React.FormEvent) {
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

    updateQuestion(question.id, payload)
    toast.success('Đã cập nhật câu hỏi')
    navigate(`/teacher/question-banks/${bank.id}`)
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <Heading level={1} className="text-lg font-bold">
          Chi tiết câu hỏi
        </Heading>
        <Badge tone="info" size="sm">
          {type}
        </Badge>
        <Badge tone="neutral" size="sm">
          {difficulty}
        </Badge>
      </header>
      <Text size="sm" tone="muted">
        {bank.name} · sửa nội dung câu hỏi và đáp án rồi lưu.
      </Text>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Form onSubmit={handleSubmit} noValidate className="space-y-3">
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
                setErrors((prev) => ({ ...prev, options: undefined }))
              }}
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
            idPrefix="edit-q"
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
              setErrors((prev) => ({ ...prev, topic: undefined }))
            }}
            onAddTopic={(newTopic) => {
              setTopics((prev) => (prev.includes(newTopic) ? prev : [...prev, newTopic]))
              setErrors((prev) => ({ ...prev, topic: undefined }))
            }}
          />

          <QuestionOptionsFieldset
            idPrefix="edit-q"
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
            <SubmitButton>Lưu chỉnh sửa</SubmitButton>
            <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="outline" size="md">
              Quay lại ngân hàng
            </ButtonLink>
          </footer>
        </Form>
      </Card>
    </div>
  )
}

export default function TeacherQuestionEditPage() {
  const { bankId = '', questionId = '' } = useParams()
  const question = useMockTeacherStore((s) =>
    s.questions.find((item) => item.id === questionId && item.bankId === bankId)
  )
  const bank = useMockTeacherStore((s) => s.banks.find((item) => item.id === bankId))

  if (!bank || !question) return <Text tone="muted">Không tìm thấy câu hỏi.</Text>

  return <TeacherQuestionEditForm key={question.id} bank={bank} question={question} />
}
