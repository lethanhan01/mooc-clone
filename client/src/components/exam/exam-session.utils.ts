import type { AttemptResultResponse, QuestionType } from '@/types'

export function normalizeQuestionType(qtype?: QuestionType | string | null): 'SINGLE' | 'MULTI' | 'FILL' {
  const upper = (qtype ?? 'SINGLE_CHOICE').toUpperCase()
  if (upper === 'MULTI' || upper === 'MULTIPLE_CHOICE') return 'MULTI'
  if (upper === 'FILL') return 'FILL'
  return 'SINGLE'
}

export function extractInitialAnswersFromAttempt(attempt: AttemptResultResponse): {
  initialAnswers: Record<number, number>
  initialMultiAnswers: Record<number, number[]>
  initialTextAnswers: Record<number, string>
  initialFlags: Record<number, boolean>
} {
  const initialAnswers: Record<number, number> = {}
  const initialMultiAnswers: Record<number, number[]> = {}
  const initialTextAnswers: Record<number, string> = {}
  const initialFlags: Record<number, boolean> = {}

  const qMap = new Map<number, string>()
  attempt.questions?.forEach((q) => {
    qMap.set(q.id, normalizeQuestionType(q.questionType))
  })

  for (const ans of attempt.answers ?? []) {
    if (ans.isFlagged) {
      initialFlags[ans.questionId] = true
    }
    const qtype = qMap.get(ans.questionId) ?? 'SINGLE'
    if (qtype === 'MULTI') {
      if (ans.selectedOptionIds && ans.selectedOptionIds.length > 0) {
        initialMultiAnswers[ans.questionId] = ans.selectedOptionIds
      } else if (ans.answerText) {
        const ids = ans.answerText
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
        if (ids.length > 0) initialMultiAnswers[ans.questionId] = ids
      } else if (ans.selectedOptionId) {
        initialMultiAnswers[ans.questionId] = [ans.selectedOptionId]
      }
    } else if (qtype === 'FILL') {
      if (ans.answerText && ans.answerText.trim()) {
        initialTextAnswers[ans.questionId] = ans.answerText
      }
    } else if (ans.selectedOptionId) {
      initialAnswers[ans.questionId] = ans.selectedOptionId
    }
  }

  return { initialAnswers, initialMultiAnswers, initialTextAnswers, initialFlags }
}

export function isQuestionAnswered(
  questionId: number,
  qtype: QuestionType | string | undefined,
  answers: Record<number, number>,
  multiAnswers: Record<number, number[]>,
  textAnswers: Record<number, string>
): boolean {
  const kind = normalizeQuestionType(qtype)
  if (kind === 'MULTI') return (multiAnswers[questionId]?.length ?? 0) > 0
  if (kind === 'FILL') return Boolean(textAnswers[questionId]?.trim())
  return answers[questionId] != null
}
