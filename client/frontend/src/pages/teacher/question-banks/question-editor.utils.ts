import type { DifficultyLevel, QuestionResponse, QuestionType } from '@/types'

export type EditorQuestionType = 'SINGLE' | 'MULTI' | 'FILL'
export type EditorDifficulty = 'EASY' | 'MEDIUM' | 'HARD'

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
  type: EditorQuestionType
  content: string
  difficulty: EditorDifficulty
  topic: string
  options: { content: string; isCorrect: boolean }[]
}

export function toEditorQuestionType(raw?: QuestionType | string | null): EditorQuestionType {
  const upper = (raw ?? 'SINGLE').toUpperCase()
  if (upper === 'MULTI' || upper === 'MULTIPLE_CHOICE') return 'MULTI'
  return upper === 'FILL' ? 'FILL' : 'SINGLE'
}

export function toEditorDifficulty(raw?: DifficultyLevel | string | null): EditorDifficulty {
  const upper = (raw ?? 'EASY').toUpperCase()
  return upper === 'MEDIUM' || upper === 'HARD' ? upper : 'EASY'
}

export const QUESTION_TYPE_OPTIONS: { value: EditorQuestionType; label: string }[] = [
  { value: 'SINGLE', label: 'Trắc nghiệm 1 đáp án' },
  { value: 'MULTI', label: 'Nhiều đáp án' },
  { value: 'FILL', label: 'Điền khuyết' },
]

export const DIFFICULTY_OPTIONS: { value: EditorDifficulty; label: string }[] = [
  { value: 'EASY', label: 'Dễ' },
  { value: 'MEDIUM', label: 'Trung bình' },
  { value: 'HARD', label: 'Khó' },
]

export const DEFAULT_QUESTION_TOPICS = ['Quy trình', 'Kiểm thử', 'Quản lý dự án', 'Agile', 'UX', 'A11y']

const uniqueTrimmed = (values: string[]) => Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)))

export const parseTopicList = (topicValue: string) => uniqueTrimmed(topicValue.split(','))
export const formatTopicList = (topics: string[]) => uniqueTrimmed(topics).join(', ')
export const getAvailableTopics = (questions: QuestionResponse[], selectedTopics: string[]) =>
  uniqueTrimmed([...DEFAULT_QUESTION_TOPICS, ...questions.flatMap((q) => parseTopicList(q.topic)), ...selectedTopics])

export function ensureChoiceOptions(options: QuestionOptionDraft[]): QuestionOptionDraft[] {
  if (options.length >= 4) return options
  const next = [...options]
  while (next.length < 4) next.push({ key: `option-row-${next.length}`, content: '', isCorrect: false })
  return next
}

export function createOptionDrafts(
  initial?: { content: string; isCorrect?: boolean | null }[],
  type: EditorQuestionType = 'SINGLE'
): QuestionOptionDraft[] {
  const source = initial?.length
    ? initial.map((o) => ({ content: o.content, isCorrect: Boolean(o.isCorrect) }))
    : [{ content: '', isCorrect: true }, { content: '', isCorrect: false }, { content: '', isCorrect: false }, { content: '', isCorrect: false }]
  const base = source.map((o, i) => ({ key: `option-row-${i}`, ...o }))
  return type === 'FILL' ? base : ensureChoiceOptions(base)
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
  currentType: EditorQuestionType
  autoPromotedMulti: boolean
}) {
  const nextOptions = options.map((item, i) => (i === index ? { ...item, isCorrect: checked } : item))
  const correctCount = nextOptions.filter((item) => item.isCorrect).length
  if (currentType === 'SINGLE' && correctCount > 1) return { options: nextOptions, nextType: 'MULTI' as const, nextAutoPromotedMulti: true }
  if (currentType === 'MULTI' && autoPromotedMulti && correctCount <= 1) return { options: nextOptions, nextType: 'SINGLE' as const, nextAutoPromotedMulti: false }
  return { options: nextOptions, nextType: currentType, nextAutoPromotedMulti: currentType === 'MULTI' ? autoPromotedMulti : false }
}

export function changeQuestionTypeState({ nextType, options }: { nextType: EditorQuestionType; options: QuestionOptionDraft[] }) {
  if (nextType === 'FILL') return { type: 'FILL' as const, options, autoPromotedMulti: false }
  const normalized = ensureChoiceOptions(options)
  if (nextType === 'SINGLE') {
    const first = normalized.findIndex((item) => item.isCorrect)
    const narrowed = first >= 0 ? normalized.map((item, i) => ({ ...item, isCorrect: i === first })) : normalized
    return { type: 'SINGLE' as const, options: narrowed, autoPromotedMulti: false }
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
  type: EditorQuestionType
  content: string
  difficulty: EditorDifficulty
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
    return { errors, payload: { type: 'FILL', content: trimmedContent, difficulty, topic: formattedTopic, options: [{ content: fillAnswer, isCorrect: true }] } }
  }

  const filled = options.map((o) => ({ content: o.content.trim(), isCorrect: o.isCorrect })).filter((o) => o.content.length > 0)
  if (filled.length === 0) errors.options = 'Nhập ít nhất một đáp án'
  else if (!filled.some((o) => o.isCorrect)) errors.options = 'Chọn ít nhất một đáp án đúng'
  if (Object.keys(errors).length > 0) return { errors, payload: null }

  const savedType: EditorQuestionType = filled.filter((o) => o.isCorrect).length > 1 ? 'MULTI' : type
  return { errors, payload: { type: savedType, content: trimmedContent, difficulty, topic: formattedTopic, options: filled } }
}
