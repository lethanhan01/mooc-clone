import type { DifficultyLevel, QuestionResponse, QuestionType } from '@/types'

export type EditorQuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE'
export type EditorDifficulty = 'EASY' | 'MEDIUM' | 'HARD'
export interface QuestionOptionDraft { key: string; content: string; isCorrect: boolean }
export interface QuestionFormErrors { content?: string; topic?: string; options?: string }

export const QUESTION_TYPE_OPTIONS: { value: EditorQuestionType; label: string }[] = [
  { value: 'SINGLE_CHOICE', label: 'Trắc nghiệm 1 đáp án' },
  { value: 'MULTIPLE_CHOICE', label: 'Nhiều đáp án' },
]
export const DIFFICULTY_OPTIONS: { value: EditorDifficulty; label: string }[] = [
  { value: 'EASY', label: 'Dễ' }, { value: 'MEDIUM', label: 'Trung bình' }, { value: 'HARD', label: 'Khó' },
]
export const DEFAULT_QUESTION_TOPICS = ['Quy trình', 'Kiểm thử', 'Quản lý dự án', 'Agile', 'UX', 'A11y']

const uniq = (values: string[]) => Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)))
export const normalizeSingleTopic = (v?: string | null) => (v ?? '').trim()
export const getAvailableTopics = (questions: QuestionResponse[], selected: string) =>
  uniq([...DEFAULT_QUESTION_TOPICS, ...questions.map((q) => normalizeSingleTopic(q.topic)), selected])

export function toEditorQuestionType(raw?: QuestionType | string | null): EditorQuestionType {
  const u = (raw ?? 'SINGLE_CHOICE').toUpperCase()
  return u === 'MULTI' || u === 'MULTIPLE_CHOICE' ? 'MULTIPLE_CHOICE' : 'SINGLE_CHOICE'
}

export function toEditorDifficulty(raw?: DifficultyLevel | string | null): EditorDifficulty {
  const u = (raw ?? 'EASY').toUpperCase()
  return u === 'MEDIUM' || u === 'HARD' ? u : 'EASY'
}

export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 8

let nextOptionKeySeq = 1
function makeOptionKey(): string {
  nextOptionKeySeq += 1
  return `option-row-${nextOptionKeySeq}`
}

export function ensureChoiceOptions(options: QuestionOptionDraft[], minCount = MIN_OPTIONS): QuestionOptionDraft[] {
  const next = [...options]
  while (next.length < minCount) next.push({ key: makeOptionKey(), content: '', isCorrect: false })
  return next.slice(0, MAX_OPTIONS)
}

export function createOptionDrafts(initial?: { content: string; isCorrect?: boolean | null }[]): QuestionOptionDraft[] {
  if (initial && initial.length > 0) {
    const mapped = initial.slice(0, MAX_OPTIONS).map((o, i) => ({
      key: `option-init-${i}`,
      content: o.content,
      isCorrect: Boolean(o.isCorrect),
    }))
    return ensureChoiceOptions(mapped, MIN_OPTIONS)
  }
  return [
    { key: 'option-init-0', content: '', isCorrect: true },
    { key: 'option-init-1', content: '', isCorrect: false },
    { key: 'option-init-2', content: '', isCorrect: false },
    { key: 'option-init-3', content: '', isCorrect: false },
  ]
}

export function addOptionDraft(options: QuestionOptionDraft[]): QuestionOptionDraft[] {
  if (options.length >= MAX_OPTIONS) return options
  return [...options, { key: makeOptionKey(), content: '', isCorrect: false }]
}

export function removeOptionDraft({ options, index, currentType, autoPromotedMulti }: {
  options: QuestionOptionDraft[]; index: number; currentType: EditorQuestionType; autoPromotedMulti: boolean
}) {
  if (options.length <= MIN_OPTIONS) {
    return { options, nextType: currentType, nextAutoPromotedMulti: autoPromotedMulti }
  }
  const next = options.filter((_, i) => i !== index)
  const correctCount = next.filter((o) => o.isCorrect).length
  if (currentType === 'MULTIPLE_CHOICE' && autoPromotedMulti && correctCount <= 1) {
    return { options: next, nextType: 'SINGLE_CHOICE' as const, nextAutoPromotedMulti: false }
  }
  return { options: next, nextType: currentType, nextAutoPromotedMulti: autoPromotedMulti }
}

export function toggleOptionCorrectState({ options, index, checked, currentType, autoPromotedMulti }: {
  options: QuestionOptionDraft[]; index: number; checked: boolean; currentType: EditorQuestionType; autoPromotedMulti: boolean
}) {
  const next = options.map((item, i) => (i === index ? { ...item, isCorrect: checked } : item))
  const n = next.filter((item) => item.isCorrect).length
  if (currentType === 'SINGLE_CHOICE' && n > 1) return { options: next, nextType: 'MULTIPLE_CHOICE' as const, nextAutoPromotedMulti: true }
  if (currentType === 'MULTIPLE_CHOICE' && autoPromotedMulti && n <= 1) return { options: next, nextType: 'SINGLE_CHOICE' as const, nextAutoPromotedMulti: false }
  return { options: next, nextType: currentType, nextAutoPromotedMulti: currentType === 'MULTIPLE_CHOICE' ? autoPromotedMulti : false }
}

export function changeQuestionTypeState({ nextType, options }: { nextType: EditorQuestionType; options: QuestionOptionDraft[] }) {
  const norm = ensureChoiceOptions(options)
  if (nextType === 'SINGLE_CHOICE') {
    const first = norm.findIndex((o) => o.isCorrect)
    return { type: 'SINGLE_CHOICE' as const, options: first >= 0 ? norm.map((o, i) => ({ ...o, isCorrect: i === first })) : norm, autoPromotedMulti: false }
  }
  return { type: nextType, options: norm, autoPromotedMulti: false }
}

export function validateAndBuildQuestionPayload({ type, content, difficulty, topic, options }: {
  type: EditorQuestionType; content: string; difficulty: EditorDifficulty; topic: string; options: QuestionOptionDraft[]
}) {
  const errors: QuestionFormErrors = {}
  const trimmed = content.trim()
  const cleanTopic = normalizeSingleTopic(topic)
  if (!trimmed) errors.content = 'Nhập nội dung câu hỏi'
  if (!cleanTopic) errors.topic = 'Chọn hoặc nhập một chủ đề'
  const filled = options.map((o) => ({ content: o.content.trim(), isCorrect: o.isCorrect })).filter((o) => o.content)
  if (filled.length < MIN_OPTIONS) errors.options = `Nhập ít nhất ${MIN_OPTIONS} phương án trả lời`
  else if (filled.length > MAX_OPTIONS) errors.options = `Tối đa ${MAX_OPTIONS} phương án trả lời`
  else if (!filled.some((o) => o.isCorrect)) errors.options = 'Chọn ít nhất một đáp án đúng'
  if (Object.keys(errors).length) return { errors, payload: null }
  const savedType: EditorQuestionType = filled.filter((o) => o.isCorrect).length > 1 ? 'MULTIPLE_CHOICE' : type
  return { errors, payload: { type: savedType, content: trimmed, difficulty, topic: cleanTopic, options: filled } }
}
