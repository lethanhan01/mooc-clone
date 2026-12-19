import type { AttemptResultResponse, QuestionType } from '@/types'

export function normalizeQuestionType(qtype?: QuestionType | string | null): 'SINGLE' | 'MULTI' {
  const upper = (qtype ?? 'SINGLE_CHOICE').toUpperCase()
  if (upper === 'MULTI' || upper === 'MULTIPLE_CHOICE') return 'MULTI'
  return 'SINGLE'
}

export function extractInitialAnswersFromAttempt(attempt: AttemptResultResponse): {
  initialAnswers: Record<number, number>
  initialMultiAnswers: Record<number, number[]>
  initialFlags: Record<number, boolean>
} {
  const initialAnswers: Record<number, number> = {}
  const initialMultiAnswers: Record<number, number[]> = {}
  const initialFlags: Record<number, boolean> = {}

  const qMap = new Map<number, 'SINGLE' | 'MULTI'>()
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
      } else if (ans.selectedOptionId) {
        initialMultiAnswers[ans.questionId] = [ans.selectedOptionId]
      }
    } else if (ans.selectedOptionId) {
      initialAnswers[ans.questionId] = ans.selectedOptionId
    }
  }

  return { initialAnswers, initialMultiAnswers, initialFlags }
}

export function isQuestionAnswered(
  questionId: number,
  qtype: QuestionType | string | undefined,
  answers: Record<number, number>,
  multiAnswers: Record<number, number[]>
): boolean {
  const kind = normalizeQuestionType(qtype)
  if (kind === 'MULTI') return (multiAnswers[questionId]?.length ?? 0) > 0
  return answers[questionId] != null
}
