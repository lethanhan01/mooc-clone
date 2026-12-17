import type { DifficultyLevel, QuestionResponse, QuestionType } from '@/types'

export type EditorQuestionType = 'SINGLE' | 'MULTI' | 'FILL'
export type EditorDifficulty = 'EASY' | 'MEDIUM' | 'HARD'
export interface QuestionOptionDraft { key: string; content: string; isCorrect: boolean }
export interface QuestionFormErrors { content?: string; topic?: string; options?: string }

export const QUESTION_TYPE_OPTIONS: { value: EditorQuestionType; label: string }[] = [
  { value: 'SINGLE', label: 'Trắc nghiệm 1 đáp án' },
  { value: 'MULTI', label: 'Nhiều đáp án' },
  { value: 'FILL', label: 'Điền khuyết' },
]
export const DIFFICULTY_OPTIONS: { value: EditorDifficulty; label: string }[] = [
  { value: 'EASY', label: 'Dễ' }, { value: 'MEDIUM', label: 'Trung bình' }, { value: 'HARD', label: 'Khó' },
]
export const DEFAULT_QUESTION_TOPICS = ['Quy trình', 'Kiểm thử', 'Quản lý dự án', 'Agile', 'UX', 'A11y']

const uniq = (values: string[]) => Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)))
export const parseTopicList = (v: string) => uniq(v.split(','))
export const formatTopicList = (t: string[]) => uniq(t).join(', ')
export const getAvailableTopics = (questions: QuestionResponse[], selected: string[]) =>
  uniq([...DEFAULT_QUESTION_TOPICS, ...questions.flatMap((q) => parseTopicList(q.topic)), ...selected])

export function toEditorQuestionType(raw?: QuestionType | string | null): EditorQuestionType {
  const u = (raw ?? 'SINGLE').toUpperCase()
  return u === 'MULTI' || u === 'MULTIPLE_CHOICE' ? 'MULTI' : u === 'FILL' ? 'FILL' : 'SINGLE'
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

export function createOptionDrafts(initial?: { content: string; isCorrect?: boolean | null }[], type: EditorQuestionType = 'SINGLE'): QuestionOptionDraft[] {
  const src = initial?.length
    ? initial.map((o) => ({ content: o.content, isCorrect: Boolean(o.isCorrect) }))
    : [{ content: '', isCorrect: true }, { content: '', isCorrect: false }, { content: '', isCorrect: false }, { content: '', isCorrect: false }]
  const base = src.map((o, i) => ({ key: `option-row-${i}`, ...o }))
  return type === 'FILL' ? base : ensureChoiceOptions(base)
}

export function toggleOptionCorrectState({ options, index, checked, currentType, autoPromotedMulti }: {
  options: QuestionOptionDraft[]; index: number; checked: boolean; currentType: EditorQuestionType; autoPromotedMulti: boolean
}) {
  const next = options.map((item, i) => (i === index ? { ...item, isCorrect: checked } : item))
  const n = next.filter((item) => item.isCorrect).length
  if (currentType === 'SINGLE' && n > 1) return { options: next, nextType: 'MULTI' as const, nextAutoPromotedMulti: true }
  if (currentType === 'MULTI' && autoPromotedMulti && n <= 1) return { options: next, nextType: 'SINGLE' as const, nextAutoPromotedMulti: false }
  return { options: next, nextType: currentType, nextAutoPromotedMulti: currentType === 'MULTI' ? autoPromotedMulti : false }
}

export function changeQuestionTypeState({ nextType, options }: { nextType: EditorQuestionType; options: QuestionOptionDraft[] }) {
  if (nextType === 'FILL') return { type: 'FILL' as const, options, autoPromotedMulti: false }
  const norm = ensureChoiceOptions(options)
  if (nextType === 'SINGLE') {
    const first = norm.findIndex((o) => o.isCorrect)
    return { type: 'SINGLE' as const, options: first >= 0 ? norm.map((o, i) => ({ ...o, isCorrect: i === first })) : norm, autoPromotedMulti: false }
  }
  return { type: nextType, options: norm, autoPromotedMulti: false }
}

export function validateAndBuildQuestionPayload({ type, content, difficulty, topics, options }: {
  type: EditorQuestionType; content: string; difficulty: EditorDifficulty; topics: string[]; options: QuestionOptionDraft[]
}) {
  const errors: QuestionFormErrors = {}
  const trimmed = content.trim(), topic = formatTopicList(topics)
  if (!trimmed) errors.content = 'Nhập nội dung câu hỏi'
  if (!topic) errors.topic = 'Chọn ít nhất một chủ đề'
  if (type === 'FILL') {
    const fillAns = options[0]?.content.trim() ?? ''
    if (!fillAns) errors.options = 'Nhập đáp án đúng'
    if (Object.keys(errors).length) return { errors, payload: null }
    return { errors, payload: { type: 'FILL' as const, content: trimmed, difficulty, topic, options: [{ content: fillAns, isCorrect: true }] } }
  }
  const filled = options.map((o) => ({ content: o.content.trim(), isCorrect: o.isCorrect })).filter((o) => o.content)
  if (!filled.length) errors.options = 'Nhập ít nhất một đáp án'
  else if (!filled.some((o) => o.isCorrect)) errors.options = 'Chọn ít nhất một đáp án đúng'
  if (Object.keys(errors).length) return { errors, payload: null }
  const savedType: EditorQuestionType = filled.filter((o) => o.isCorrect).length > 1 ? 'MULTI' : type
  return { errors, payload: { type: savedType, content: trimmed, difficulty, topic, options: filled } }
}
