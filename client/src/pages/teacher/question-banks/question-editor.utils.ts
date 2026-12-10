import type { Difficulty, MockQuestion, QuestionType } from '@/mocks/teacher-workflow.fixtures'

export interface QuestionOptionDraft {
  key: string
  content: string
  isCorrect: boolean
}

export interface QuestionFormErrors {
  content?: string
  topic?: string
  options?: string
}

export interface QuestionDraftPayload {
  type: QuestionType
  content: string
  difficulty: Difficulty
  topic: string
  options: { content: string; isCorrect: boolean }[]
}

export const QUESTION_TYPE_OPTIONS: { value: QuestionType; label: string }[] = [
  { value: 'SINGLE', label: 'Trắc nghiệm 1 đáp án' },
  { value: 'MULTI', label: 'Nhiều đáp án' },
  { value: 'FILL', label: 'Điền khuyết' },
]

export const DIFFICULTY_OPTIONS: { value: Difficulty; label: string }[] = [
  { value: 'EASY', label: 'Dễ' },
  { value: 'MEDIUM', label: 'Trung bình' },
  { value: 'HARD', label: 'Khó' },
]

export const DEFAULT_QUESTION_TOPICS = [
  'Quy trình',
  'Kiểm thử',
  'Quản lý dự án',
  'Agile',
  'UX',
  'A11y',
]

export function parseTopicList(topicValue: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of topicValue.split(',')) {
    const trimmed = part.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result
}

export function formatTopicList(topics: string[]): string {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const topic of topics) {
    const trimmed = topic.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      unique.push(trimmed)
    }
  }
  return unique.join(', ')
}

export function getAvailableTopics(questions: MockQuestion[], selectedTopics: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const appendTopic = (value: string) => {
    const trimmed = value.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }

  for (const preset of DEFAULT_QUESTION_TOPICS) appendTopic(preset)
  for (const question of questions) {
    for (const part of parseTopicList(question.topic)) appendTopic(part)
  }
  for (const selected of selectedTopics) appendTopic(selected)

  return result
}

export function createOptionDrafts(
  initial?: { content: string; isCorrect: boolean }[],
  type: QuestionType = 'SINGLE'
): QuestionOptionDraft[] {
  const source =
    initial && initial.length > 0
      ? initial
      : [
          { content: '', isCorrect: true },
          { content: '', isCorrect: false },
          { content: '', isCorrect: false },
          { content: '', isCorrect: false },
        ]
  const base = source.map((option, index) => ({
    key: `option-row-${index}`,
    content: option.content,
    isCorrect: option.isCorrect,
  }))
  return type === 'FILL' ? base : ensureChoiceOptions(base)
}

export function ensureChoiceOptions(options: QuestionOptionDraft[]): QuestionOptionDraft[] {
  if (options.length >= 4) return options
  const next = [...options]
  while (next.length < 4) {
    next.push({
      key: `option-row-${next.length}`,
      content: '',
      isCorrect: false,
    })
  }
  return next
}

export function toggleOptionCorrectState({
  options,
  index,
  checked,
  currentType,
  autoPromotedMulti,
}: {
  options: QuestionOptionDraft[]
  index: number
  checked: boolean
  currentType: QuestionType
  autoPromotedMulti: boolean
}): {
  options: QuestionOptionDraft[]
  nextType: QuestionType
  nextAutoPromotedMulti: boolean
} {
  const nextOptions = options.map((item, itemIndex) =>
    itemIndex === index ? { ...item, isCorrect: checked } : item
  )
  const correctCount = nextOptions.filter((item) => item.isCorrect).length

  if (currentType === 'SINGLE' && correctCount > 1) {
    return {
      options: nextOptions,
      nextType: 'MULTI',
      nextAutoPromotedMulti: true,
    }
  }

  if (currentType === 'MULTI' && autoPromotedMulti && correctCount <= 1) {
    return {
      options: nextOptions,
      nextType: 'SINGLE',
      nextAutoPromotedMulti: false,
    }
  }

  return {
    options: nextOptions,
    nextType: currentType,
    nextAutoPromotedMulti: currentType === 'MULTI' ? autoPromotedMulti : false,
  }
}

export function changeQuestionTypeState({
  nextType,
  options,
}: {
  nextType: QuestionType
  options: QuestionOptionDraft[]
}): {
  type: QuestionType
  options: QuestionOptionDraft[]
  autoPromotedMulti: boolean
} {
  if (nextType === 'FILL') {
    return { type: 'FILL', options, autoPromotedMulti: false }
  }

  const normalized = ensureChoiceOptions(options)
  if (nextType === 'SINGLE') {
    const firstCorrectIndex = normalized.findIndex((item) => item.isCorrect)
    const narrowed =
      firstCorrectIndex >= 0
        ? normalized.map((item, index) => ({ ...item, isCorrect: index === firstCorrectIndex }))
        : normalized
    return { type: 'SINGLE', options: narrowed, autoPromotedMulti: false }
  }

  return { type: nextType, options: normalized, autoPromotedMulti: false }
}

export function validateAndBuildQuestionPayload({
  type,
  content,
  difficulty,
  topics,
  options,
}: {
  type: QuestionType
  content: string
  difficulty: Difficulty
  topics: string[]
  options: QuestionOptionDraft[]
}): { errors: QuestionFormErrors; payload: QuestionDraftPayload | null } {
  const errors: QuestionFormErrors = {}
  const trimmedContent = content.trim()
  const formattedTopic = formatTopicList(topics)

  if (!trimmedContent) errors.content = 'Nhập nội dung câu hỏi'
  if (!formattedTopic) errors.topic = 'Chọn ít nhất một chủ đề'

  if (type === 'FILL') {
    const fillAnswer = options[0]?.content.trim() ?? ''
    if (!fillAnswer) errors.options = 'Nhập đáp án đúng'
    if (Object.keys(errors).length > 0) return { errors, payload: null }
    return {
      errors,
      payload: {
        type: 'FILL',
        content: trimmedContent,
        difficulty,
        topic: formattedTopic,
        options: [{ content: fillAnswer, isCorrect: true }],
      },
    }
  }

  const filledOptions = options
    .map((option) => ({ content: option.content.trim(), isCorrect: option.isCorrect }))
    .filter((option) => option.content.length > 0)

  if (filledOptions.length === 0) {
    errors.options = 'Nhập ít nhất một đáp án'
  } else if (!filledOptions.some((option) => option.isCorrect)) {
    errors.options = 'Chọn ít nhất một đáp án đúng'
  }

  if (Object.keys(errors).length > 0) return { errors, payload: null }

  const correctCount = filledOptions.filter((option) => option.isCorrect).length
  const savedType: QuestionType = correctCount > 1 ? 'MULTI' : type

  return {
    errors,
    payload: {
      type: savedType,
      content: trimmedContent,
      difficulty,
      topic: formattedTopic,
      options: filledOptions,
    },
  }
}
