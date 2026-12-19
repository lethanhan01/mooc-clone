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

export function ensureChoiceOptions(options: QuestionOptionDraft[]): QuestionOptionDraft[] {
  const next = [...options]
  while (next.length < 4) next.push({ key: `option-row-${next.length}`, content: '', isCorrect: false })
  return next
}

export function createOptionDrafts(initial?: { content: string; isCorrect?: boolean | null }[]): QuestionOptionDraft[] {
  const src = initial?.length
    ? initial.map((o) => ({ content: o.content, isCorrect: Boolean(o.isCorrect) }))
    : [{ content: '', isCorrect: true }, { content: '', isCorrect: false }, { content: '', isCorrect: false }, { content: '', isCorrect: false }]
  return ensureChoiceOptions(src.map((o, i) => ({ key: `option-row-${i}`, ...o })))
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
  if (filled.length < 2) errors.options = 'Nhập ít nhất 2 phương án trả lời'
  else if (!filled.some((o) => o.isCorrect)) errors.options = 'Chọn ít nhất một đáp án đúng'
  if (Object.keys(errors).length) return { errors, payload: null }
  const savedType: EditorQuestionType = filled.filter((o) => o.isCorrect).length > 1 ? 'MULTIPLE_CHOICE' : type
  return { errors, payload: { type: savedType, content: trimmed, difficulty, topic: cleanTopic, options: filled } }
}
